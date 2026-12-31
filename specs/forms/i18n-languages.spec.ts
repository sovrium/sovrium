/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SHIPPED_FORM_WORDS } from '@/domain/models/app/languages/form-words'
import { expect, test } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { Response } from '@playwright/test'

/**
 * E2E Tests for a Form's Own Words in Every Shipped Language
 *
 * User Story: US-FORMS-I18N-LANGUAGES, criteria APP-FORMS-LANGUAGES-001 to -007
 * (DEC-1522 and its Amendment A1)
 *
 * The engine's own words around a form (Submit, Next, Step 1 of 2, a refusal)
 * ship in forty-two languages, four of them right to left; a language it does
 * not ship, or holds for review, reads the app's fallback words.
 */

test.use({ serverMode: 'inprocess' })

type RefusalBody = {
  readonly message?: string
  readonly fieldErrors?: ReadonlyArray<{ readonly name: string; readonly message: string }>
}

/** A shipped language's submit and required-field sentence, read from the catalogue the engine ships. */
const shippedWordsOf = (
  code: string
): { readonly submit: string; readonly requiredNamed: string } => {
  const words = SHIPPED_FORM_WORDS[code]
  const submit = words?.['form.submit']
  const requiredNamed = words?.['form.requiredNamed']
  if (submit === undefined || requiredNamed === undefined) {
    throw new Error(`the engine ships no form words in '${code}'`)
  }
  return { submit, requiredNamed }
}

// ── The form's own words in forty-two languages (DEC-1522, A1) ──────────────
//
// The engine ships its form words (Submit, Next, Step 1 of 2, a refusal) in forty-two
// languages; an author may reword any of them under `sovrium.form.*`.

/**
 * The forty languages the engine ships its form words in beside English and
 * French. Irish, Swahili, Filipino and Icelandic are held for review
 * (DEC-1522 A1) and read the fallback (APP-FORMS-LANGUAGES-007).
 */
const SHIPPED_BESIDE_EN_FR = [
  { code: 'af', locale: 'af-ZA', label: 'Afrikaans', direction: 'ltr' },
  { code: 'ar', locale: 'ar-SA', label: 'العربية', direction: 'rtl' },
  { code: 'bg', locale: 'bg-BG', label: 'Български', direction: 'ltr' },
  { code: 'bn', locale: 'bn-BD', label: 'বাংলা', direction: 'ltr' },
  { code: 'ca', locale: 'ca-ES', label: 'Català', direction: 'ltr' },
  { code: 'cs', locale: 'cs-CZ', label: 'Čeština', direction: 'ltr' },
  { code: 'da', locale: 'da-DK', label: 'Dansk', direction: 'ltr' },
  { code: 'de', locale: 'de-DE', label: 'Deutsch', direction: 'ltr' },
  { code: 'el', locale: 'el-GR', label: 'Ελληνικά', direction: 'ltr' },
  { code: 'es', locale: 'es-ES', label: 'Español', direction: 'ltr' },
  { code: 'et', locale: 'et-EE', label: 'Eesti', direction: 'ltr' },
  { code: 'fa', locale: 'fa-IR', label: 'فارسی', direction: 'rtl' },
  { code: 'fi', locale: 'fi-FI', label: 'Suomi', direction: 'ltr' },
  { code: 'he', locale: 'he-IL', label: 'עברית', direction: 'rtl' },
  { code: 'hi', locale: 'hi-IN', label: 'हिन्दी', direction: 'ltr' },
  { code: 'hr', locale: 'hr-HR', label: 'Hrvatski', direction: 'ltr' },
  { code: 'hu', locale: 'hu-HU', label: 'Magyar', direction: 'ltr' },
  { code: 'id', locale: 'id-ID', label: 'Bahasa Indonesia', direction: 'ltr' },
  { code: 'it', locale: 'it-IT', label: 'Italiano', direction: 'ltr' },
  { code: 'ja', locale: 'ja-JP', label: '日本語', direction: 'ltr' },
  { code: 'ko', locale: 'ko-KR', label: '한국어', direction: 'ltr' },
  { code: 'lt', locale: 'lt-LT', label: 'Lietuvių', direction: 'ltr' },
  { code: 'lv', locale: 'lv-LV', label: 'Latviešu', direction: 'ltr' },
  { code: 'ms', locale: 'ms-MY', label: 'Bahasa Melayu', direction: 'ltr' },
  { code: 'nb', locale: 'nb-NO', label: 'Norsk bokmål', direction: 'ltr' },
  { code: 'nl', locale: 'nl-NL', label: 'Nederlands', direction: 'ltr' },
  { code: 'pl', locale: 'pl-PL', label: 'Polski', direction: 'ltr' },
  { code: 'pt', locale: 'pt-BR', label: 'Português', direction: 'ltr' },
  { code: 'ro', locale: 'ro-RO', label: 'Română', direction: 'ltr' },
  { code: 'ru', locale: 'ru-RU', label: 'Русский', direction: 'ltr' },
  { code: 'sk', locale: 'sk-SK', label: 'Slovenčina', direction: 'ltr' },
  { code: 'sl', locale: 'sl-SI', label: 'Slovenščina', direction: 'ltr' },
  { code: 'sr', locale: 'sr-RS', label: 'Српски', direction: 'ltr' },
  { code: 'sv', locale: 'sv-SE', label: 'Svenska', direction: 'ltr' },
  { code: 'th', locale: 'th-TH', label: 'ไทย', direction: 'ltr' },
  { code: 'tr', locale: 'tr-TR', label: 'Türkçe', direction: 'ltr' },
  { code: 'uk', locale: 'uk-UA', label: 'Українська', direction: 'ltr' },
  { code: 'ur', locale: 'ur-PK', label: 'اردو', direction: 'rtl' },
  { code: 'vi', locale: 'vi-VN', label: 'Tiếng Việt', direction: 'ltr' },
  { code: 'zh', locale: 'zh-CN', label: '中文', direction: 'ltr' },
] as const

/** A baking school's sign-up, labelled in German, English, Spanish, Arabic and Hebrew. */
const bakingSchoolApp = (germanOverrides: Readonly<Record<string, string>> = {}) => ({
  name: 'backstube-kurse',
  languages: {
    default: 'de',
    supported: [
      { code: 'de', locale: 'de-DE', label: 'Deutsch', direction: 'ltr' as const },
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
      { code: 'es', locale: 'es-ES', label: 'Español', direction: 'ltr' as const },
      { code: 'ar', locale: 'ar-EG', label: 'العربية', direction: 'rtl' as const },
      { code: 'he', locale: 'he-IL', label: 'עברית', direction: 'rtl' as const },
    ],
    translations: {
      de: { 'kurs.firstName': 'Vorname', 'kurs.email': 'E-Mail-Adresse', ...germanOverrides },
      en: { 'kurs.firstName': 'First name', 'kurs.email': 'Email address' },
      es: { 'kurs.firstName': 'Nombre', 'kurs.email': 'Correo electrónico' },
      ar: { 'kurs.firstName': 'الاسم الأول', 'kurs.email': 'البريد الإلكتروني' },
      he: { 'kurs.firstName': 'שם פרטי', 'kurs.email': 'דוא״ל' },
    },
  },
  tables: [
    {
      id: 1,
      name: 'kurs_anmeldungen',
      fields: [
        { id: 1, name: 'first_name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'email', type: 'email' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'kurs-anmeldung',
      title: 'Anmeldung zum Backkurs',
      submitTo: { table: 'kurs_anmeldungen' },
      layout: 'multi-step' as const,
      steps: [
        { id: 'du', title: 'Du', fields: ['first_name'] },
        { id: 'kontakt', title: 'Kontakt', fields: ['email'] },
      ],
      fields: [
        {
          kind: 'table-field' as const,
          column: 'first_name',
          label: '$t:kurs.firstName',
          required: true,
        },
        { kind: 'table-field' as const, column: 'email', label: '$t:kurs.email' },
      ],
    },
    {
      id: 2,
      name: 'rundbrief',
      title: 'Rundbrief',
      submitTo: { table: 'kurs_anmeldungen' },
      fields: [
        {
          kind: 'table-field' as const,
          column: 'first_name',
          label: '$t:kurs.firstName',
          required: true,
        },
      ],
    },
  ],
})

/** A one-question newsletter declaring the given languages, its question labelled Name. */
const newsletterApp = (
  name: string,
  languages: {
    readonly default: string
    readonly fallback?: string
    readonly supported: ReadonlyArray<{
      readonly code: string
      readonly locale: string
      readonly label: string
      readonly direction: 'ltr' | 'rtl'
    }>
  }
) => ({
  name,
  languages,
  tables: [
    {
      id: 1,
      name: 'subscribers',
      fields: [{ id: 1, name: 'full_name', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'newsletter',
      title: 'Newsletter',
      submitTo: { table: 'subscribers' },
      fields: [
        { kind: 'table-field' as const, column: 'full_name', label: 'Name', required: true },
      ],
    },
  ],
})

/** The address the script for the `index`-th language posts from, behind the declared proxy. */
const scriptAddress = (index: number): string => `198.51.100.${String(index + 1)}`

test.describe('US-FORMS-I18N-LANGUAGES: the form’s own words in forty-two languages', () => {
  test(
    'APP-FORMS-LANGUAGES-001: on a German app a two-step form reads Weiter, Zurück, Schritt 1 von 2 named Fortschritt, Absenden and its required legend in German, with no English form word, and the English page loads no German form word',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a German baking school whose sign-up takes two steps
      await startServerWithSchema(bakingSchoolApp())

      // WHEN: a visitor opens the sign-up
      await page.goto('/forms/kurs-anmeldung')

      // THEN: the way on reads « Weiter », the progress line « Schritt 1 von 2 »,
      // named « Fortschritt », and the required legend is German
      await expect(page.getByRole('button', { name: 'Weiter' })).toBeVisible()
      const progress = page.getByRole('status', { name: 'Fortschritt' })
      await expect(progress).toHaveText('Schritt 1 von 2')
      await expect(page.locator('[data-form-required-legend]')).toHaveText(
        'Mit * markierte Felder sind Pflichtfelder'
      )
      await expect(page.getByRole('button', { name: 'Next' })).toHaveCount(0)

      // WHEN: she answers the first step and moves on
      await page.getByLabel('Vorname').fill('Lena')
      await page.getByRole('button', { name: 'Weiter' }).click()
      await expect(page.getByLabel('E-Mail-Adresse')).toBeVisible()

      // THEN: the way back reads « Zurück », the submit « Absenden », and the
      // progress line, rewritten in the browser, still speaks German
      await expect(page.getByRole('button', { name: 'Zurück' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Absenden' })).toBeVisible()
      await expect(progress).toHaveText('Schritt 2 von 2')
      await expect(page.locator('form')).not.toContainText(/\b(Previous|Submit|Step \d of \d)\b/)

      // WHEN: an English reader opens the same form, every script it loads recorded
      const scripts: Response[] = []
      page.on('response', (response) => {
        if (response.request().resourceType() === 'script') scripts.push(response)
      })
      await page.goto('/forms/kurs-anmeldung?lang=en')
      await expect(page.getByRole('button', { name: 'Next' })).toBeVisible()

      // THEN: neither the page nor any of its scripts carries a German form word
      expect(await page.content()).not.toContain('Pflichtfelder')
      for (const body of await Promise.all(scripts.map((script) => script.text()))) {
        expect(body).not.toContain('Pflichtfelder')
        expect(body).not.toContain('Schritt {current} von {total}')
      }
    }
  )

  test(
    'APP-FORMS-LANGUAGES-002: the server refuses an empty required field in German and in Spanish, in the language the form was served in, naming the field by its label',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the baking school's newsletter, its first name labelled per language
      await startServerWithSchema(bakingSchoolApp())

      // WHEN: a script posts the German form with the first name left empty
      const german = await request.post(
        '/api/forms/rundbrief/submissions?surface=embed&lang=de-DE',
        {
          data: { first_name: '' },
        }
      )

      // THEN: the refusal is German and names the field by its German label
      expect(german.status()).toBe(400)
      expect(((await german.json()) as RefusalBody).fieldErrors).toEqual([
        { name: 'first_name', message: 'Vorname ist ein Pflichtfeld' },
      ])

      // WHEN: the same empty answer is posted to the Spanish form
      const spanish = await request.post(
        '/api/forms/rundbrief/submissions?surface=embed&lang=es-ES',
        {
          data: { first_name: '' },
        }
      )

      // THEN: the refusal is Spanish and names the field by its Spanish label
      expect(spanish.status()).toBe(400)
      expect(((await spanish.json()) as RefusalBody).fieldErrors).toEqual([
        { name: 'first_name', message: 'El campo Nombre es obligatorio' },
      ])

      // GIVEN (control): the English form still refuses in English
      const english = await request.post(
        '/api/forms/rundbrief/submissions?surface=embed&lang=en-GB',
        {
          data: { first_name: '' },
        }
      )
      expect(((await english.json()) as RefusalBody).fieldErrors).toEqual([
        { name: 'first_name', message: 'First name is required' },
      ])

      // AND: nothing was stored
      expect((await executeQuery('SELECT first_name FROM kurs_anmeldungen')).rows).toEqual([])
    }
  )

  test(
    'APP-FORMS-LANGUAGES-003: an Arabic form declared right to left reads التالي, السابق, إرسال and الخطوة 1 من 2 with its way back at the right of its submit, and a Hebrew one reads שליחה',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the baking school, its Arabic declared right to left
      await startServerWithSchema(bakingSchoolApp())

      // WHEN: an Arabic reader opens the sign-up
      await page.goto('/forms/kurs-anmeldung?lang=ar')

      // THEN: the page is Arabic, right to left, and its way on reads « التالي »
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
      await expect(page.getByRole('button', { name: 'التالي' })).toBeVisible()
      await expect(page.getByRole('status', { name: 'التقدم' })).toHaveText('الخطوة 1 من 2')

      // WHEN: she answers the first step and moves on
      await page.getByLabel('الاسم الأول').fill('ليلى')
      await page.getByRole('button', { name: 'التالي' }).click()
      await expect(page.getByLabel('البريد الإلكتروني')).toBeVisible()

      // THEN: the way back reads « السابق » and sits at the right of the submit « إرسال »
      const back = await page.getByRole('button', { name: 'السابق' }).boundingBox()
      const send = await page.getByRole('button', { name: 'إرسال' }).boundingBox()
      if (back === null || send === null) throw new Error('the step buttons are not drawn')
      expect(back.x).toBeGreaterThan(send.x + send.width)
      await expect(page.locator('form')).not.toContainText(/\b(Previous|Submit|Next)\b/)

      // WHEN: a Hebrew reader opens the newsletter
      await page.goto('/forms/rundbrief?lang=he')

      // THEN: its submit reads « שליחה », right to left
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
      await expect(page.getByRole('button', { name: 'שליחה' })).toBeVisible()
    }
  )

  test(
    'APP-FORMS-LANGUAGES-004: each language shipped beside English and French draws its own submit word and refuses an empty required field in its own sentence, naming the field by its label',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: a newsletter declaring every shipped language, English by default,
      // behind one declared proxy: each language's script posts from its own
      // address, since a form takes ten answers per address a minute
      await startServerWithSchema(
        newsletterApp('newsletter-every-language', {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
            ...SHIPPED_BESIDE_EN_FR,
          ],
        }),
        { mode: 'spawn', env: { TRUSTED_PROXY_HOPS: '1' } }
      )

      for (const [index, language] of SHIPPED_BESIDE_EN_FR.entries()) {
        // WHEN: a reader opens the newsletter in that language
        await page.goto(`/forms/newsletter?lang=${language.code}`)

        // THEN: the page carries the language's code and its submit is not English
        await expect(page.locator('html'), language.code).toHaveAttribute(
          'lang',
          new RegExp(`^${language.code}`)
        )
        const words = shippedWordsOf(language.code)
        const submit = page.locator('form button[type="submit"]')
        await expect(submit, language.code).toHaveText(words.submit)
        await expect(page.locator('form'), language.code).not.toContainText('form.')

        // WHEN: a script posts the form in that language with the name left empty
        const refused = await request.post(
          `/api/forms/newsletter/submissions?surface=embed&lang=${language.locale}`,
          { data: { full_name: '' }, headers: { 'X-Forwarded-For': scriptAddress(index) } }
        )

        // THEN: it is refused in that language's own sentence, the label filled in
        expect(refused.status(), language.code).toBe(400)
        expect(((await refused.json()) as RefusalBody).fieldErrors, language.code).toEqual([
          { name: 'full_name', message: words.requiredNamed.replace('{label}', 'Name') },
        ])
      }
    }
  )

  test(
    'APP-FORMS-LANGUAGES-005: an override under sovrium.form.next in German rewords the way on while the shipped German words stay for the rest',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the baking school rewording the way on as « Fortfahren »
      await startServerWithSchema(bakingSchoolApp({ 'sovrium.form.next': 'Fortfahren' }))

      // WHEN: a visitor opens the sign-up
      await page.goto('/forms/kurs-anmeldung')

      // THEN: the way on reads the override, and the progress line the shipped German
      await expect(page.getByRole('button', { name: 'Fortfahren' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Weiter' })).toHaveCount(0)
      await expect(page.getByRole('status', { name: 'Fortschritt' })).toHaveText('Schritt 1 von 2')

      // WHEN: she moves on
      await page.getByLabel('Vorname').fill('Lena')
      await page.getByRole('button', { name: 'Fortfahren' }).click()

      // THEN: the way back and the submit read the shipped German
      await expect(page.getByRole('button', { name: 'Zurück' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Absenden' })).toBeVisible()
    }
  )

  test(
    'APP-FORMS-LANGUAGES-006: a form served in a language the engine does not ship reads its words in the fallback language, and sovrium validate prints one form-words-fallback notice for it and none for a shipped language',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a French newsletter that also declares Welsh, French as its fallback
      const frenchWelsh = newsletterApp('cylchlythyr', {
        default: 'fr',
        fallback: 'fr',
        supported: [
          { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          { code: 'cy', locale: 'cy-GB', label: 'Cymraeg', direction: 'ltr' },
        ],
      })
      await startServerWithSchema(frenchWelsh)

      // WHEN: a Welsh reader opens it
      await page.goto('/forms/newsletter?lang=cy')

      // THEN: the page is Welsh, and the engine's words, which it does not ship
      // in Welsh, read in French
      await expect(page.locator('html')).toHaveAttribute('lang', /^cy/)
      await expect(page.getByRole('button', { name: 'Envoyer' })).toBeVisible()

      // WHEN: the author validates the config
      const configPath = await createTempConfigFile(JSON.stringify(frenchWelsh), 'json')
      const welsh = await captureCliCommand('validate', [configPath]).finally(() =>
        cleanupTempConfigFile(configPath)
      )

      // THEN: it is valid, and one notice says how many words Welsh forms show in French
      expect(welsh.exitCode).toBe(0)
      const notices = `${welsh.stdout}\n${welsh.stderr}`
        .split('\n')
        .filter((line: string) => line.includes('form-words-fallback'))
      expect(notices).toHaveLength(1)
      expect(notices[0]).toContain('Cymraeg (cy)')
      expect(notices[0]).toContain('Français (fr)')
      expect(notices[0]).toMatch(/show \d+ built-in words in Français \(fr\)/)
      expect(notices[0]).toContain('languages.translations.cy')

      // GIVEN (control): the same newsletter declaring German, a shipped language
      const controlPath = await createTempConfigFile(
        JSON.stringify(
          newsletterApp('rundbrief-de', {
            default: 'fr',
            supported: [
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              { code: 'de', locale: 'de-DE', label: 'Deutsch', direction: 'ltr' },
            ],
          })
        ),
        'json'
      )
      const german = await captureCliCommand('validate', [controlPath]).finally(() =>
        cleanupTempConfigFile(controlPath)
      )

      // THEN: it is valid and prints no such notice
      expect(german.exitCode).toBe(0)
      expect(`${german.stdout}\n${german.stderr}`).not.toContain('form-words-fallback')
    }
  )

  test(
    'APP-FORMS-LANGUAGES-007: a language held for review and a Traditional-Chinese locale read the fallback words and are each named by a form-words-fallback notice, while a European-Portuguese locale reads the shipped Portuguese',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: a Dublin language school's newsletter, English by default, also
      // declared in Irish, in Chinese for its Taipei office (zh-TW) and in
      // Portuguese for its Lisbon office (pt-PT)
      const schoolNewsletter = newsletterApp('scoil-teanga', {
        default: 'en',
        fallback: 'en',
        supported: [
          { code: 'en', locale: 'en-IE', label: 'English', direction: 'ltr' },
          { code: 'ga', locale: 'ga-IE', label: 'Gaeilge', direction: 'ltr' },
          { code: 'zh', locale: 'zh-TW', label: '繁體中文', direction: 'ltr' },
          { code: 'pt', locale: 'pt-PT', label: 'Português (Portugal)', direction: 'ltr' },
        ],
      })
      await startServerWithSchema(schoolNewsletter)

      // WHEN: an Irish reader opens it
      await page.goto('/forms/newsletter?lang=ga')

      // THEN: the page is Irish, but the engine's words, held for review in
      // Irish, read the English fallback
      await expect(page.locator('html')).toHaveAttribute('lang', /^ga/)
      await expect(page.locator('form button[type="submit"]')).toHaveText('Submit')

      // WHEN: a reader of the Taipei office opens it
      await page.goto('/forms/newsletter?lang=zh')

      // THEN: the simplified Chinese words are not served to a Traditional
      // Chinese locale: the submit reads the English fallback
      await expect(page.locator('form button[type="submit"]')).toHaveText('Submit')
      await expect(page.locator('form')).not.toContainText(shippedWordsOf('zh').submit)

      // WHEN: a reader of the Lisbon office opens it
      await page.goto('/forms/newsletter?lang=pt')

      // THEN: the shipped Portuguese serves every Portuguese locale
      await expect(page.locator('form button[type="submit"]')).toHaveText(
        shippedWordsOf('pt').submit
      )

      // WHEN: a script posts the Irish form with the name left empty
      const irish = await request.post('/api/forms/newsletter/submissions?surface=embed&lang=ga', {
        data: { full_name: '' },
      })

      // THEN: the refusal reads the English fallback sentence, by the label
      expect(((await irish.json()) as RefusalBody).fieldErrors).toEqual([
        { name: 'full_name', message: 'Name is required' },
      ])

      // WHEN: the author validates the config
      const configPath = await createTempConfigFile(JSON.stringify(schoolNewsletter), 'json')
      const validated = await captureCliCommand('validate', [configPath]).finally(() =>
        cleanupTempConfigFile(configPath)
      )

      // THEN: it is valid, and exactly two notices name Irish and the
      // Traditional-Chinese language; Portuguese earns none
      expect(validated.exitCode).toBe(0)
      const notices = `${validated.stdout}\n${validated.stderr}`
        .split('\n')
        .filter((line: string) => line.includes('form-words-fallback'))
      expect(notices).toHaveLength(2)
      expect(notices.some((line) => line.includes('Gaeilge (ga)'))).toBe(true)
      expect(notices.some((line) => line.includes('繁體中文 (zh)'))).toBe(true)
      expect(notices.join('\n')).not.toContain('(pt)')
      expect(notices.every((line) => /in English \(en\)/.test(line))).toBe(true)
    }
  )

  // @regression — the file's one regression
  test(
    'APP-FORMS-LANGUAGES-REGRESSION: a baking school serves its forms in German, Spanish, Arabic and Hebrew, and every shipped language words its submit and refusal',
    { tag: ['@regression', '@domain:forms'] },
    async ({ page, startServerWithSchema, request }) => {
      // Covers: APP-FORMS-LANGUAGES-001, APP-FORMS-LANGUAGES-002, APP-FORMS-LANGUAGES-003, APP-FORMS-LANGUAGES-004, APP-FORMS-LANGUAGES-005, APP-FORMS-LANGUAGES-006, APP-FORMS-LANGUAGES-007 (5 boots)

      await test.step('APP-FORMS-LANGUAGES-001 + APP-FORMS-LANGUAGES-002 + APP-FORMS-LANGUAGES-003: a German two-step form, German and Spanish refusals by label, Arabic and Hebrew right to left', async () => {
        await startServerWithSchema(bakingSchoolApp(), { freshDatabase: true })
        await page.goto('/forms/kurs-anmeldung')
        const progress = page.getByRole('status', { name: 'Fortschritt' })
        await expect(progress).toHaveText('Schritt 1 von 2')
        await expect(page.locator('[data-form-required-legend]')).toHaveText(
          'Mit * markierte Felder sind Pflichtfelder'
        )
        await page.getByLabel('Vorname').fill('Lena')
        await page.getByRole('button', { name: 'Weiter' }).click()
        await expect(page.getByRole('button', { name: 'Zurück' })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Absenden' })).toBeVisible()
        await expect(progress).toHaveText('Schritt 2 von 2')
        const scripts: Response[] = []
        page.on('response', (response) => {
          if (response.request().resourceType() === 'script') scripts.push(response)
        })
        await page.goto('/forms/kurs-anmeldung?lang=en')
        await expect(page.getByRole('button', { name: 'Next' })).toBeVisible()
        expect(await page.content()).not.toContain('Pflichtfelder')
        for (const body of await Promise.all(scripts.map((script) => script.text()))) {
          expect(body).not.toContain('Pflichtfelder')
        }
        for (const [lang, message] of [
          ['de-DE', 'Vorname ist ein Pflichtfeld'],
          ['es-ES', 'El campo Nombre es obligatorio'],
        ] as const) {
          const refused = await request.post(
            `/api/forms/rundbrief/submissions?surface=embed&lang=${lang}`,
            { data: { first_name: '' } }
          )
          expect(((await refused.json()) as RefusalBody).fieldErrors, lang).toEqual([
            { name: 'first_name', message },
          ])
        }
        await page.goto('/forms/kurs-anmeldung?lang=ar')
        await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
        await expect(page.getByRole('status', { name: 'التقدم' })).toHaveText('الخطوة 1 من 2')
        await page.getByLabel('الاسم الأول').fill('ليلى')
        await page.getByRole('button', { name: 'التالي' }).click()
        const back = await page.getByRole('button', { name: 'السابق' }).boundingBox()
        const send = await page.getByRole('button', { name: 'إرسال' }).boundingBox()
        if (back === null || send === null) throw new Error('the step buttons are not drawn')
        expect(back.x).toBeGreaterThan(send.x + send.width)
        await page.goto('/forms/rundbrief?lang=he')
        await expect(page.getByRole('button', { name: 'שליחה' })).toBeVisible()
      })

      await test.step('APP-FORMS-LANGUAGES-005: an override under sovrium.form.next rewords the German way on only', async () => {
        await startServerWithSchema(bakingSchoolApp({ 'sovrium.form.next': 'Fortfahren' }), {
          freshDatabase: true,
        })
        await page.goto('/forms/kurs-anmeldung')
        await expect(page.getByRole('button', { name: 'Weiter' })).toHaveCount(0)
        await page.getByLabel('Vorname').fill('Lena')
        await page.getByRole('button', { name: 'Fortfahren' }).click()
        await expect(page.getByRole('button', { name: 'Absenden' })).toBeVisible()
      })

      await test.step('APP-FORMS-LANGUAGES-004: every language shipped beside English and French draws its own submit and refusal', async () => {
        await startServerWithSchema(
          newsletterApp('newsletter-every-language', {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
              ...SHIPPED_BESIDE_EN_FR,
            ],
          }),
          { freshDatabase: true, mode: 'spawn', env: { TRUSTED_PROXY_HOPS: '1' } }
        )
        for (const [index, language] of SHIPPED_BESIDE_EN_FR.entries()) {
          const words = shippedWordsOf(language.code)
          await page.goto(`/forms/newsletter?lang=${language.code}`)
          await expect(page.locator('form button[type="submit"]'), language.code).toHaveText(
            words.submit
          )
          const refused = await request.post(
            `/api/forms/newsletter/submissions?surface=embed&lang=${language.locale}`,
            { data: { full_name: '' }, headers: { 'X-Forwarded-For': scriptAddress(index) } }
          )
          expect(((await refused.json()) as RefusalBody).fieldErrors, language.code).toEqual([
            { name: 'full_name', message: words.requiredNamed.replace('{label}', 'Name') },
          ])
        }
      })

      await test.step('APP-FORMS-LANGUAGES-006: a language the engine does not ship reads the fallback, and validate says how many words', async () => {
        const frenchWelsh = newsletterApp('cylchlythyr', {
          default: 'fr',
          fallback: 'fr',
          supported: [
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            { code: 'cy', locale: 'cy-GB', label: 'Cymraeg', direction: 'ltr' },
          ],
        })
        await startServerWithSchema(frenchWelsh, { freshDatabase: true })
        await page.goto('/forms/newsletter?lang=cy')
        await expect(page.getByRole('button', { name: 'Envoyer' })).toBeVisible()
        const configPath = await createTempConfigFile(JSON.stringify(frenchWelsh), 'json')
        const welsh = await captureCliCommand('validate', [configPath]).finally(() =>
          cleanupTempConfigFile(configPath)
        )
        expect(welsh.exitCode).toBe(0)
        const notices = `${welsh.stdout}\n${welsh.stderr}`
          .split('\n')
          .filter((line: string) => line.includes('form-words-fallback'))
        expect(notices).toHaveLength(1)
        expect(notices[0]).toMatch(/show \d+ built-in words in Français \(fr\)/)
      })

      await test.step('APP-FORMS-LANGUAGES-007: a held language and a Traditional-Chinese locale read the fallback, a European-Portuguese locale the shipped Portuguese', async () => {
        const school = newsletterApp('scoil-teanga', {
          default: 'en',
          fallback: 'en',
          supported: [
            { code: 'en', locale: 'en-IE', label: 'English', direction: 'ltr' },
            { code: 'ga', locale: 'ga-IE', label: 'Gaeilge', direction: 'ltr' },
            { code: 'zh', locale: 'zh-TW', label: '繁體中文', direction: 'ltr' },
            { code: 'pt', locale: 'pt-PT', label: 'Português (Portugal)', direction: 'ltr' },
          ],
        })
        await startServerWithSchema(school, { freshDatabase: true })
        const submit = page.locator('form button[type="submit"]')
        await page.goto('/forms/newsletter?lang=ga')
        await expect(submit).toHaveText('Submit')
        await page.goto('/forms/newsletter?lang=zh')
        await expect(submit).toHaveText('Submit')
        await page.goto('/forms/newsletter?lang=pt')
        await expect(submit).toHaveText(shippedWordsOf('pt').submit)
        const configPath = await createTempConfigFile(JSON.stringify(school), 'json')
        const validated = await captureCliCommand('validate', [configPath]).finally(() =>
          cleanupTempConfigFile(configPath)
        )
        const notices = `${validated.stdout}\n${validated.stderr}`
          .split('\n')
          .filter((line: string) => line.includes('form-words-fallback'))
        expect(notices).toHaveLength(2)
        expect(notices.join('\n')).not.toContain('(pt)')
      })
    }
  )
})
